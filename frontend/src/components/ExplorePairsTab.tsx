// Copyright (c) 2025-2026, RTE (https://www.rte-france.com)
// This Source Code Form is subject to the terms of the Mozilla Public License, version 2.0.
// If a copy of the Mozilla Public License, version 2.0 was not distributed with this file,
// you can obtain one at http://mozilla.org/MPL/2.0/.
// SPDX-License-Identifier: MPL-2.0
// This file is part of Co-Study4Grid a Power Grid Study tool Assistant Interface to help solve contigencies for a grid state under study.

import React from 'react';
import type { ActionDetail, CombinedAction, AnalysisResult } from '../types';
import { colors } from '../styles/tokens';
import { currentMw, scoredMwKind, typedMw } from '../utils/injectionActions';
import type { SimulationFeedback } from '../utils/combinations';
import ActionName from './ActionName';

export interface ScoredActionEntry {
    actionId: string;
    score: number;
    type: string;
    mwStart: number | null;
}

interface ExplorePairsTabProps {
    scoredActionsList: ScoredActionEntry[];
    selectedIds: Set<string>;
    onToggle: (id: string) => void;
    onClearSelection: () => void;
    /** The selected actions together: each chip tells its action's coefficient. */
    estimate: CombinedAction | null;
    /** The simulation of an action alone, once there is one. */
    simulationOf: (id: string) => SimulationFeedback | null;
    analysisResult: AnalysisResult | null;
    simulating: boolean;
    monitoringFactor: number;
    /** What is typed in the MW field of each row (``useTypedMw``). */
    typed: Readonly<Record<string, string>>;
    onTypeMw: (actionId: string, text: string) => void;
    /** Simulate a single action from its row, with the MW typed there: the
     *  amount to shed / curtail, or the signed change of a redispatch. None
     *  typed, it is simulated as it is — as the recommender makes it, when it
     *  never was. */
    onSimulateSingle: (actionId: string, targetMw?: number) => void;
    /** Names the actions (their card title) and the lines; ids on hover. */
    displayName?: (id: string) => string;
    /** The details of the actions simulated so far (defaults to the
     *  analysis'): an action reads by what it acts on. */
    actionDetails?: Record<string, ActionDetail>;
}

/**
 * The actions to combine, any number of them: a click on a row selects its
 * action, and `CombinationCard`, below, tells what the selected ones do together.
 */
const ExplorePairsTab: React.FC<ExplorePairsTabProps> = ({
    scoredActionsList,
    selectedIds,
    onToggle,
    onClearSelection,
    estimate,
    simulationOf,
    analysisResult,
    simulating,
    monitoringFactor,
    typed,
    onTypeMw,
    onSimulateSingle,
    displayName = (id: string) => id,
    actionDetails = analysisResult?.actions,
}) => {
    const scoreTypeOf = (id: string) => scoredActionsList.find(item => item.actionId === id)?.type;
    const betaOf = (id: string) => estimate?.betas?.[estimate.action_ids.indexOf(id)];
    return (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
            {/* Selection Chips Header */}
            <div style={{ background: colors.surfaceMuted, padding: '10px 15px', borderRadius: '6px', marginBottom: '15px', border: `1px solid ${colors.border}` }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <div style={{ fontSize: '12px', fontWeight: 'bold', color: colors.textSecondary }}>Selected Actions ({selectedIds.size})</div>
                    <button
                        onClick={onClearSelection}
                        disabled={selectedIds.size === 0}
                        style={{ background: 'none', border: 'none', color: colors.brand, fontSize: '11px', cursor: 'pointer', padding: 0 }}
                    >Clear All</button>
                </div>
                <div style={{ display: 'flex', gap: '8px', minHeight: '30px', flexWrap: 'wrap' }} data-testid="selection-chips">
                    {selectedIds.size === 0 ? (
                        <div style={{ color: colors.textTertiary, fontSize: '12px', fontStyle: 'italic', display: 'flex', alignItems: 'center' }}>Click rows in the table below to select...</div>
                    ) : (
                        Array.from(selectedIds).map(id => {
                            const beta = betaOf(id);
                            return (
                                <div key={id} data-testid={`chip-${id}`} style={{ background: colors.brandSoft, color: colors.brand, padding: '4px 10px', borderRadius: '20px', fontSize: '11px', fontWeight: 'bold', border: `1px solid ${colors.brand}`, display: 'flex', alignItems: 'center', gap: '6px' }}>
                                    <ActionName id={id} displayName={displayName} details={actionDetails?.[id]}
                                        actionScores={analysisResult?.action_scores} type={scoreTypeOf(id)} copy={false} />
                                    {beta !== undefined && (
                                        <span title="Superposition coefficient: 1 when the other actions change nothing to the effect of this one" style={{ fontWeight: 'normal', fontFamily: 'monospace', whiteSpace: 'nowrap' }}>
                                            β {beta.toFixed(2)}
                                        </span>
                                    )}
                                    <span onClick={(e) => { e.stopPropagation(); onToggle(id); }} style={{ cursor: 'pointer', fontSize: '14px', lineHeight: '10px' }}>&times;</span>
                                </div>
                            );
                        })
                    )}
                </div>
            </div>

            {/* Grouped Table — the row set is already filtered by the
                shared ActionFilterRings in the modal header. It takes the
                window's height the chips and the combination's card leave. */}
            <div data-testid="explore-pairs-scroll" style={{ flexGrow: 1, flexBasis: 0, minHeight: 160, overflowY: 'auto', border: `1px solid ${colors.borderSubtle}`, borderRadius: '4px', marginBottom: '15px' }}>
                {(() => {
                    const filteredList = scoredActionsList;

                    const types = Array.from(new Set(filteredList.map(item => item.type)));

                    if (filteredList.length === 0) {
                        return (
                            <div style={{ textAlign: 'center', color: colors.textTertiary, fontStyle: 'italic', padding: '40px 20px' }}>
                                No scored actions available for this filter.
                            </div>
                        );
                    }

                    return types.map(type => (
                        <div key={type} style={{ marginBottom: '1px' }}>
                            <div style={{ fontSize: '11px', fontWeight: 600, color: colors.textSecondary, backgroundColor: colors.surfaceMuted, padding: '4px 10px', borderBottom: `1px solid ${colors.border}`, display: 'flex', justifyContent: 'space-between' }}>
                                <span>{type.replace(/_/g, ' ').toUpperCase()}</span>
                                <span>{filteredList.filter(item => item.type === type).length} actions</span>
                            </div>
                            <table className="action-table" style={{ margin: 0, border: 'none' }}>
                                <tbody>
                                    {filteredList
                                        .filter(item => item.type === type)
                                        .map(({ actionId, score, mwStart }) => {
                                            const isSelected = selectedIds.has(actionId);
                                            const simResult = simulationOf(actionId);

                                            // The field of an action that sets an MW reads the one it is
                                            // at, once simulated, until another one is typed over it.
                                            const mwKind = scoredMwKind(actionId, type);
                                            const mwText = typed[actionId] ?? currentMw(mwKind, actionDetails?.[actionId])?.toFixed(1) ?? '';

                                            return (
                                                <tr
                                                    key={actionId}
                                                    className={isSelected ? 'selected' : ''}
                                                    onClick={() => onToggle(actionId)}
                                                    style={{ cursor: 'pointer', background: isSelected ? colors.warningSoft : colors.surfaceRaised }}
                                                >
                                                    <td style={{ width: '30px', padding: '8px 0 8px 12px' }}>
                                                        <input type="checkbox" checked={isSelected} readOnly style={{ cursor: 'pointer' }} />
                                                    </td>
                                                    <td style={{ fontWeight: 'bold', fontSize: '12px' }}>
                                                        <ActionName id={actionId} displayName={displayName} details={actionDetails?.[actionId]}
                                                            actionScores={analysisResult?.action_scores} type={type} testId={`explore-name-${actionId}`} />
                                                    </td>
                                                    {mwKind ? (
                                                        <td onClick={(e) => e.stopPropagation()} style={{ width: '72px', textAlign: 'right', paddingRight: '4px' }}>
                                                            <input
                                                                data-testid={`explore-mw-${actionId}`}
                                                                type="number"
                                                                step={0.1}
                                                                min={mwKind === 'reduction' ? 0 : undefined}
                                                                max={mwKind === 'reduction' ? (mwStart ?? undefined) : undefined}
                                                                placeholder={mwKind === 'delta' ? 'Δ' : (mwStart != null ? mwStart.toFixed(1) : '0')}
                                                                title={`${mwKind === 'delta' ? 'Signed redispatch increment (MW): raise > 0, lower < 0.' : 'Target MW to shed / curtail.'} Typed for a selected action, it counts at once in the estimate.`}
                                                                value={mwText}
                                                                onChange={(e) => onTypeMw(actionId, e.target.value)}
                                                                style={{ width: '64px', fontSize: '11px', fontFamily: 'monospace', padding: '2px 4px', border: `1px solid ${mwKind === 'delta' ? colors.info : colors.border}`, borderRadius: '3px', textAlign: 'right' }}
                                                            />
                                                        </td>
                                                    ) : (
                                                        <td style={{ width: '72px', textAlign: 'right', fontFamily: 'monospace', fontSize: '11px', color: mwStart == null ? colors.textTertiary : colors.textPrimary }}>
                                                            {mwStart != null ? `${mwStart.toFixed(1)}` : 'N/A'}
                                                        </td>
                                                    )}
                                                    <td style={{ width: '60px', textAlign: 'right' }}>
                                                        <span className="metric-badge metric-score" style={{ transform: 'scale(0.9)', display: 'inline-block' }}>
                                                            {score.toFixed(2)}
                                                        </span>
                                                    </td>
                                                    <td style={{ width: '80px', textAlign: 'right' }}>
                                                        {!simResult ? (
                                                            <span style={{ color: colors.textTertiary, fontStyle: 'italic', fontSize: '10px' }}>Untested</span>
                                                        ) : simResult.non_convergence ? (
                                                            <span title={simResult.non_convergence} style={{ color: colors.danger, fontSize: '11px', fontWeight: 600, cursor: 'help' }}>divergent</span>
                                                        ) : (
                                                            <span className="metric-badge metric-rho" style={{
                                                                transform: 'scale(0.9)',
                                                                display: 'inline-block',
                                                                background: (simResult.max_rho ?? 0) > monitoringFactor ? colors.dangerSoft : colors.successSoft,
                                                                color: (simResult.max_rho ?? 0) > monitoringFactor ? colors.dangerText : colors.successStrong,
                                                                border: '1px solid currentColor'
                                                            }}>
                                                                {((simResult.max_rho ?? 0) * 100).toFixed(1)}%
                                                            </span>
                                                        )}
                                                    </td>
                                                    <td onClick={(e) => e.stopPropagation()} style={{ width: '100px', textAlign: 'right', paddingRight: '12px' }}>
                                                        <button
                                                            onClick={() => onSimulateSingle(actionId, typedMw(mwKind, typed[actionId]))}
                                                            disabled={simulating}
                                                            style={{
                                                                padding: '3px 10px',
                                                                background: simResult ? colors.disabled : colors.brandStrong,
                                                                color: colors.textOnBrand,
                                                                border: 'none',
                                                                borderRadius: '4px',
                                                                cursor: simulating ? 'not-allowed' : 'pointer',
                                                                fontSize: '10px',
                                                                fontWeight: 'bold',
                                                                minWidth: '70px'
                                                            }}
                                                        >
                                                            {simulating ? '...' : (simResult ? 'Re-run' : 'Simulate')}
                                                        </button>
                                                    </td>
                                                </tr>
                                            );
                                        })
                                    }
                                </tbody>
                            </table>
                        </div>
                    ));
                })()}
            </div>
        </div>
    );
};

export default ExplorePairsTab;
